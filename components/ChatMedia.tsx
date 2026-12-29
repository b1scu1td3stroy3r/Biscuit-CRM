'use client';

// Files, pictures and clips in messages, and recording a clip.

import React, { useEffect, useRef, useState } from 'react';
import { Circle, Download, FileText, Mic, Monitor, Play, Square, Video } from 'lucide-react';
import { canPlay, fetchFile, isPicture, safeType, sizeText } from '../packages/storage/src/chatFiles';
import type { FileKind, FileRef } from '../packages/storage/src/messages';
import { btn, quiet, why } from './MessageParts';

const length = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const LABEL: Record<FileKind, string> = { file: 'File', voice: 'Voice clip', video: 'Video clip', screen: 'Screen recording' };

export function FileCard({ f }: { f: FileRef }) {
  const [url, setUrl] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const live = useRef(true), made = useRef('');
  useEffect(() => { live.current = true; return () => { live.current = false; if (made.current) URL.revokeObjectURL(made.current); made.current = ''; }; }, []);
  const get = async () => {
    if (made.current) return made.current;
    setBusy(true); setError('');
    try {
      const bytes = await fetchFile(f);
      if (!live.current) return '';
      made.current = URL.createObjectURL(new Blob([bytes], { type: safeType(f) }));
      setUrl(made.current);
      return made.current;
    } catch (e) { if (live.current) setError(why(e)); return ''; } finally { if (live.current) setBusy(false); }
  };
  const picture = isPicture(f), plays = canPlay(f);
  // Small pictures show by themselves. Clips and big ones wait to be asked, to save people's data.
  useEffect(() => { if (picture && f.size < 2_000_000) void get(); }, [f.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { const u = await get(); if (!u) return; const a = document.createElement('a'); a.href = u; a.download = f.name; a.click(); };
  return (
    <div className={`max-w-sm space-y-1 ${plays ? 'w-80' : ''}`}>
      {picture && url && <button type="button" onClick={save} title={`Download ${f.name}`} className="block"><img src={url} alt={f.name} className="max-h-64 rounded-lg border border-slate-700" /></button>}
      {plays && url && (f.kind === 'voice' ? <audio controls src={url} aria-label={LABEL.voice} className="w-full" /> : <video controls playsInline src={url} aria-label={LABEL[f.kind]} className="max-h-72 w-full rounded-lg border border-slate-700 bg-black" />)}
      {!(url && (picture || plays)) && (
        <button type="button" disabled={busy} onClick={plays ? get : picture ? get : save} className="flex w-full items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-2 text-left text-xs hover:border-amber-400 disabled:opacity-60">
          {plays ? <Play className="h-4 w-4 shrink-0 text-amber-300" /> : <FileText className="h-4 w-4 shrink-0 text-amber-300" />}
          <span className="min-w-0"><span className="block truncate font-semibold text-slate-100">{plays ? `${LABEL[f.kind]}${f.secs ? `, ${length(f.secs)}` : ''}` : f.name}</span><span className="text-slate-400">{busy ? 'Getting it…' : `${sizeText(f.size)}, press to ${plays ? 'play' : picture ? 'show' : 'download'}`}</span></span>
        </button>
      )}
      {url && plays && <button type="button" onClick={save} className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"><Download className="h-3 w-3" /> Download</button>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

const MOST_SECS = 180;
const TYPES = { voice: ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'], video: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] };
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export interface Clip { name: string; type: string; bytes: ArrayBuffer; kind: FileKind; secs: number }
export function ClipRecorder({ kind, onDone, onClose }: { kind: 'voice' | 'video' | 'screen'; onDone: (c: Clip) => void; onClose: () => void }) {
  const [state, setState] = useState<'ready' | 'recording' | 'done'>('ready'), [secs, setSecs] = useState(0), [error, setError] = useState(''), [url, setUrl] = useState(''), [noSound, setNoSound] = useState(false);
  const rec = useRef<MediaRecorder | null>(null), streams = useRef<MediaStream[]>([]), clip = useRef<Clip | null>(null), began = useRef(0), view = useRef<HTMLVideoElement>(null), alive = useRef(true), made = useRef('');
  const off = () => { streams.current.forEach((s) => s.getTracks().forEach((t) => { t.onended = null; t.stop(); })); streams.current = []; };
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (rec.current?.state === 'recording') rec.current.stop(); off(); if (made.current) URL.revokeObjectURL(made.current); }; }, []);
  useEffect(() => {
    if (state !== 'recording') return;
    if (view.current && streams.current[0]) view.current.srcObject = streams.current[0];
    const t = setInterval(() => { const s = (Date.now() - began.current) / 1000; setSecs(s); if (s >= MOST_SECS) stop(); }, 250);
    return () => clearInterval(t);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => { if (rec.current?.state === 'recording') rec.current.stop(); };
  const start = async () => {
    setError(''); setNoSound(false);
    try {
      const mic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      let tracks: MediaStreamTrack[];
      if (kind === 'screen') {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } } }); streams.current = [screen];
        const voice = await mic().catch(() => null); // a silent recording is still worth having, if they know
        if (voice) streams.current.push(voice); else setNoSound(true);
        tracks = [...screen.getVideoTracks(), ...(voice?.getAudioTracks() ?? [])];
        screen.getVideoTracks()[0].onended = stop; // the browser's own "stop sharing"
      } else {
        const s = kind === 'voice' ? await mic() : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } } });
        streams.current = [s]; tracks = s.getTracks();
      }
      if (!alive.current) return off();
      const mimeType = TYPES[kind === 'voice' ? 'voice' : 'video'].find((t) => MediaRecorder.isTypeSupported(t)), chunks: Blob[] = [];
      // Three minutes at these rates fits in the biggest file that can be sent.
      const r = new MediaRecorder(new MediaStream(tracks), { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000, videoBitsPerSecond: 600_000 });
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = async () => {
        off();
        if (!alive.current) return;
        const type = (r.mimeType || (kind === 'voice' ? 'audio/webm' : 'video/webm')).split(';')[0], blob = new Blob(chunks, { type }), long = Math.max(1, Math.round((Date.now() - began.current) / 1000));
        clip.current = { name: `${LABEL[kind]}.${type.split('/')[1]}`, type, bytes: await blob.arrayBuffer(), kind, secs: long };
        if (made.current) URL.revokeObjectURL(made.current);
        made.current = URL.createObjectURL(blob); setUrl(made.current); setSecs(long); setState('done');
      };
      rec.current = r; began.current = Date.now(); r.start(1000); setSecs(0); setState('recording');
    } catch (e: any) {
      off();
      if (kind === 'screen' && e?.name === 'NotAllowedError') return; // they changed their mind
      setError(e?.name === 'NotAllowedError' ? 'Your browser won’t let Biscuit CRM use the microphone or camera. Allow it from the icon beside the address, then try again.' : e?.name === 'NotFoundError' ? `This computer doesn’t seem to have a ${kind === 'voice' ? 'microphone' : 'camera and microphone'}.` : kind === 'screen' ? 'Biscuit CRM couldn’t record your screen. Phones can’t do this.' : 'Biscuit CRM couldn’t start recording. Is another program using it?');
    }
  };
  const Icon = kind === 'voice' ? Mic : kind === 'video' ? Video : Monitor;
  return (
    <div role="group" aria-label={`Record a ${LABEL[kind].toLowerCase()}`} className="space-y-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs">
      <p className="flex items-center gap-2 font-semibold text-slate-100"><Icon className="h-4 w-4 text-amber-300" /> {LABEL[kind]} <span className="font-mono font-normal text-slate-300" role="timer">{length(secs)} of {length(MOST_SECS)}</span></p>
      {state === 'recording' && kind !== 'voice' && <video ref={view} autoPlay muted playsInline className="max-h-48 rounded-lg bg-black" />}
      {state === 'done' && (kind === 'voice' ? <audio controls src={url} className="w-full" /> : <video controls playsInline src={url} className="max-h-56 w-full rounded-lg bg-black" />)}
      {noSound && <p className="text-amber-200">Biscuit CRM couldn’t use your microphone, so this has no sound.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {state === 'ready' && <button type="button" onClick={start} className={`${btn} bg-rose-500 text-white`}><Circle className="h-3.5 w-3.5 fill-current" /> Start recording</button>}
        {state === 'recording' && <button type="button" onClick={stop} className={`${btn} bg-rose-500 text-white`}><Square className="h-3.5 w-3.5 fill-current" /> Stop</button>}
        {state === 'done' && <><button type="button" onClick={() => clip.current && onDone(clip.current)} className={`${btn} bg-emerald-500 text-slate-950`}>Add to message</button><button type="button" onClick={() => setState('ready')} className={quiet}>Record it again</button></>}
        <button type="button" onClick={onClose} className={quiet}>Cancel</button>
      </div>
    </div>
  );
}
