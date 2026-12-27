'use client';

// The call someone's in, over whichever screen they're on, and calls coming in.

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Maximize2, Mic, MicOff, Minimize2, Monitor, Phone, PhoneOff, Video, VideoOff, X } from 'lucide-react';
import { MAX_IN_CALL, OnCall, Person, RING_MS } from '../packages/storage/src/calls';
import { allHeard, clearProblem, enter, getHub, goingOn, hangUp, hearAll, Hub, mute, onHub, toggle } from '../packages/storage/src/callHub';
import { Chat, isMine } from '../packages/storage/src/messageStore';
import { refTo, findRef } from '../packages/storage/src/workBoardStore';
import { btn, quiet } from './MessageParts';
import { useChat } from './useChat';

export const useHub = (): Hub => useSyncExternalStore(onHub, getHub, getHub);
export const joinCall = async (chat: Chat, room: string, on: OnCall | null) => enter(await refTo('person', chat.me.id!), chat.me, room, on);
/** The call going on in a channel, if there is one. */
export const callIn = (chat: Chat, room: string, h: Hub): OnCall | null => goingOn(chat, h).filter((c) => c.room === room).sort((a, b) => b.people.length - a.people.length)[0] ?? null;

function Sound({ stream }: { stream: MediaStream }) {
  const el = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (el.current) { el.current.srcObject = stream; el.current.play().catch(() => {}); } }, [stream]);
  return <audio ref={el} autoPlay />;
}
function Picture({ stream, label, mirror }: { stream: MediaStream; label: string; mirror?: boolean }) {
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (el.current) { el.current.srcObject = stream; el.current.play().catch(() => {}); } }, [stream]);
  return <figure className="relative min-w-0 overflow-hidden rounded-xl bg-black"><video ref={el} autoPlay muted playsInline aria-label={label} className={`h-full max-h-[60vh] w-full object-contain ${mirror ? '-scale-x-100' : ''}`} /><figcaption className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 text-xs">{label}</figcaption></figure>;
}

/** Two soft notes, until it's answered. Browsers stay silent until the page has been clicked, so it's never the only sign. */
function Ring() {
  useEffect(() => {
    let ctx: AudioContext | null = null;
    try { ctx = new AudioContext(); } catch { return; }
    const play = () => { if (!ctx || ctx.state !== 'running') return; for (const [i, f] of [660, 880].entries()) { const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.25; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.03); g.gain.linearRampToValueAtTime(0, t + 0.22); o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.25); } };
    play(); const t = setInterval(play, 2500);
    return () => { clearInterval(t); void ctx?.close(); };
  }, []);
  return null;
}

export default function CallBar() {
  const chat = useChat(), hub = useHub();
  const [big, setBig] = useState(false), [quietened, setQuietened] = useState<string[]>([]);
  const [, again] = useState(0);
  useEffect(() => { const t = setInterval(() => again((n) => n + 1), 5000); return () => clearInterval(t); }, []);
  useEffect(() => { if (chat) hearAll(chat); }, [chat]);
  const call = hub.call, videos = !!call && (!!hub.mine.camera || !!hub.mine.screen || call.people.some((p) => p.on.camera || p.on.screen));
  useEffect(() => { if (videos) setBig(true); }, [videos]);
  const problem = hub.problem && <p role="alert" className="flex items-start gap-1.5 text-xs text-amber-200"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> <span>{hub.problem}</span><button aria-label="Dismiss" onClick={clearProblem} className="ml-auto"><X className="h-3.5 w-3.5" /></button></p>;
  if (!chat) return null;
  const mine = isMine(chat.me);
  const ringing = goingOn(chat, hub).find((c) => {
    const r = chat.rooms.find((x) => x.id === c.room), tell = chat.tell[c.room] ?? 'mentions';
    return r && !r.closed && !r.removed && c.call !== call?.id && !quietened.includes(c.call) && tell !== 'none' && (r.kind !== 'open' || tell === 'all') && Date.now() - Date.parse(c.startedAt) < RING_MS && !c.people.some((p) => mine(p.by)) && !allHeard(chat, hub).some((h) => h.s.call === c.call && h.s.kind === 'join' && mine(h.s.by));
  });
  const name = (p: Person) => findRef(chat.people, p.by)?.name ?? p.by.name;
  const box = 'fixed inset-x-2 top-2 z-[60] mx-auto rounded-2xl border bg-slate-900 p-3 text-slate-100 shadow-2xl';
  return (
    <>
      {call?.people.map((p) => p.streams.mic && <Sound key={p.peer} stream={p.streams.mic} />)}
      {ringing && (() => {
        const r = chat.rooms.find((x) => x.id === ringing.room)!, who = findRef(chat.people, ringing.people[0].by)?.name ?? ringing.people[0].by.name;
        return (
          <section role="alertdialog" aria-label="Incoming call" className={`${box} max-w-md border-emerald-500/60 ${call ? 'top-24' : ''}`}>
            {r.kind === 'direct' && !call && <Ring />}
            <p className="flex items-center gap-2 text-sm font-bold"><Phone className="h-4 w-4 text-emerald-300" /> {who} is calling{r.kind === 'direct' ? '' : ` in ${r.name}`}</p>
            <div className="mt-2 flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => { setQuietened([...quietened, ringing.call]); void joinCall(chat, ringing.room, ringing); }}>{call ? 'Leave this one and answer' : 'Answer'}</button><button className={quiet} onClick={() => setQuietened([...quietened, ringing.call])}>Not now</button></div>
          </section>
        );
      })()}
      {!call && hub.problem && <section aria-label="Call problem" className={`${box} max-w-md border-amber-500/50`}>{problem}</section>}
      {call && (
        <section aria-label="Your call" className={`${box} space-y-2 border-emerald-500/50 ${big && videos ? 'max-w-5xl' : 'max-w-lg'}`}>
          {big && videos && (
            <div className={'grid justify-items-center gap-2'}>
              {call.people.map((p) => p.on.screen && p.streams.screen && <Picture key={`${p.peer}s`} stream={p.streams.screen} label={`${name(p)}’s screen`} />)}
              <div className="flex flex-wrap justify-center gap-2 sm:col-span-2 [&>*]:w-[calc(50%-0.25rem)] sm:[&>*]:w-[calc(33%-0.25rem)]">
                {call.people.map((p) => p.on.camera && p.streams.camera && <Picture key={`${p.peer}c`} stream={p.streams.camera} label={name(p)} />)}
                {hub.mine.camera && <Picture stream={hub.mine.camera} label="You" mirror />}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-bold">{chat.rooms.find((r) => r.id === call.room)?.name ?? 'Call'}</p>
              <ul className="flex flex-wrap gap-x-3 text-slate-300">
                {!call.people.length && <li>Waiting for someone to join…</li>}
                {call.people.map((p) => <li key={p.peer} className="inline-flex items-center gap-1">{p.state === 'here' ? (p.on.mic ? <Mic className="h-3 w-3 text-emerald-300" /> : <MicOff className="h-3 w-3 text-slate-500" />) : null}{name(p)}{p.state === 'connecting' ? ', connecting…' : p.state === 'failed' ? ', couldn’t connect' : p.on.mic ? '' : <span className="sr-only">, muted</span>}</li>)}
              </ul>
            </div>
            <div className="flex items-center gap-1.5">
              <button onClick={() => mute(!hub.muted)} disabled={!hub.mine.mic} aria-pressed={hub.muted || !hub.mine.mic} title={!hub.mine.mic ? 'No microphone' : hub.muted ? 'Unmute' : 'Mute'} aria-label={hub.muted ? 'Unmute' : 'Mute'} className={`${btn} ${hub.muted || !hub.mine.mic ? 'bg-rose-500/20 text-rose-200' : 'bg-slate-800'}`}>{hub.muted || !hub.mine.mic ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</button>
              <button onClick={() => void toggle('camera')} aria-pressed={!!hub.mine.camera} title="Camera" aria-label={hub.mine.camera ? 'Turn camera off' : 'Turn camera on'} className={`${btn} ${hub.mine.camera ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800'}`}>{hub.mine.camera ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}</button>
              <button onClick={() => void toggle('screen')} aria-pressed={!!hub.mine.screen} title="Share your screen" aria-label={hub.mine.screen ? 'Stop sharing your screen' : 'Share your screen'} className={`${btn} ${hub.mine.screen ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800'}`}><Monitor className="h-4 w-4" /></button>
              {videos && <button onClick={() => setBig(!big)} aria-label={big ? 'Hide pictures' : 'Show pictures'} className={`${btn} bg-slate-800`}>{big ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>}
              <button onClick={hangUp} className={`${btn} bg-rose-500 text-white`}><PhoneOff className="h-4 w-4" /> Leave</button>
            </div>
          </div>
          {hub.mine.screen && <p className="text-xs text-emerald-200">You’re sharing your screen.</p>}
          {call.people.some((p) => p.state === 'failed') && <p className="text-xs text-amber-200">{hub.relayed ? 'One of your networks is blocking calls. Try another network, such as a phone’s hotspot.' : 'One of your networks doesn’t allow direct calls. Try another network, or set up a call relay: it’s in the Messages guide.'}</p>}
          {call.people.length + 1 >= MAX_IN_CALL && <p className="text-xs text-slate-400">That’s everyone a call can hold.</p>}
          {problem}
        </section>
      )}
    </>
  );
}
