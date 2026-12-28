'use client';

// Read aloud and Dictate: a small bar, for people who've switched either on
// under Display, and a Listen button for longer things to read.

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Mic, Pause, Play, Square, Volume2 } from 'lucide-react';
import { dictate, joinSaid } from '../lib/dictate';
import { DISPLAY_CHANGED, DISPLAY_KEY, loadDisplay } from '../lib/display';
import { canSpeak, onReading, pauseReading, readAloud, reading, stopReading, whatToRead, wordsIn, type Reading } from '../lib/readAloud';
import { isTextBox, typeInto, type TextBox } from '../packages/storage/src/quickFill';

const OFF: Reading = { on: false, paused: false };
const useReading = () => useSyncExternalStore(onReading, reading, () => OFF);
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold';
/** Pressing a button here mustn't lose what's picked out, or the box being typed in. */
const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();
const SPEEDS = [0.8, 1, 1.25, 1.5];

export function ReadingTools() {
  const [on, setOn] = useState({ aloud: false, dictate: false });
  const [speed, setSpeed] = useState(1), [note, setNote] = useState(''), [hearing, setHearing] = useState(false);
  const r = useReading(), box = useRef<TextBox | null>(null), stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    const look = () => { const d = loadDisplay(); setOn({ aloud: !!d.aloud, dictate: !!d.dictate }); if (!d.aloud) stopReading(); if (!d.dictate) stop.current?.(); };
    const other = (e: StorageEvent) => { if (e.key === DISPLAY_KEY || e.key === null) look(); };
    const focus = (e: FocusEvent) => { if (isTextBox(e.target)) box.current = e.target; };
    const away = () => { stopReading(); stop.current?.(); };
    look();
    window.addEventListener(DISPLAY_CHANGED, look); window.addEventListener('storage', other); document.addEventListener('focusin', focus); window.addEventListener('pagehide', away);
    return () => { window.removeEventListener(DISPLAY_CHANGED, look); window.removeEventListener('storage', other); document.removeEventListener('focusin', focus); window.removeEventListener('pagehide', away); away(); };
  }, []);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 12_000); return () => clearTimeout(t); }, [note]);
  if (!on.aloud && !on.dictate) return null;

  const read = async () => { setNote(''); try { await readAloud(whatToRead(), { rate: speed }); } catch (e) { setNote(why(e)); } };
  const listen = async () => {
    setNote('');
    if (hearing) return stop.current?.();
    if (!box.current?.isConnected) return setNote('Choose a box to type in first, then press Dictate.');
    stopReading();
    try {
      setHearing(true);
      stop.current = await dictate({
        onWords: (w) => {
          const el = box.current;
          if (!el?.isConnected) { stop.current?.(); return setNote('The box you were speaking into has closed.'); }
          const from = el.selectionStart ?? el.value.length, to = el.selectionEnd ?? from;
          try { typeInto(el, joinSaid(el.value.slice(0, from), w), from, to); } catch (e) { stop.current?.(); setNote(why(e)); }
        },
        onStop: (reason) => { stop.current = null; setHearing(false); if (reason) setNote(reason); },
      });
      box.current.focus();
    } catch (e) { setHearing(false); setNote(`${why(e)} Up-to-date Chrome or Edge on a computer may be able to: look under Calls, Biscuit Intelligence for the one-off download.`); }
  };
  return (
    <div data-reading-tools role="region" aria-label="Reading and dictation" className="fixed bottom-20 left-3 z-[85] max-w-[calc(100vw-1.5rem)] space-y-2 md:bottom-4">
      {note && <p role="alert" className="max-w-sm rounded-xl border border-amber-400 bg-slate-900 p-3 text-xs text-slate-100 shadow-xl">{note}</p>}
      <div className="flex w-fit flex-wrap items-center gap-1 rounded-xl border border-slate-600 bg-slate-900 p-1 shadow-xl">
        {on.aloud && (r.on ? <>
          <button type="button" onPointerDown={keep} onClick={pauseReading} className={`${btn} text-slate-100 hover:bg-slate-800`}>{r.paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />} {r.paused ? 'Carry on' : 'Pause'}</button>
          <button type="button" onPointerDown={keep} onClick={stopReading} className={`${btn} text-slate-100 hover:bg-slate-800`}><Square className="h-4 w-4" aria-hidden="true" /> Stop</button>
        </> : <button type="button" onPointerDown={keep} onClick={read} title="Reads what you’ve picked out, or the whole screen" className={`${btn} bg-amber-500 text-slate-950`}><Volume2 className="h-4 w-4" aria-hidden="true" /> Read aloud</button>)}
        {on.aloud && !r.on && <select aria-label="Reading speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100">{SPEEDS.map((s) => <option key={s} value={s}>{s === 1 ? 'Usual speed' : s < 1 ? 'Slower' : `${s} times`}</option>)}</select>}
        {on.dictate && <button type="button" aria-pressed={hearing} onPointerDown={keep} onClick={listen} className={`${btn} ${hearing ? 'bg-rose-600 text-white' : 'text-slate-100 hover:bg-slate-800'}`}><Mic className="h-4 w-4" aria-hidden="true" /> {hearing ? 'Stop dictating' : 'Dictate'}</button>}
      </div>
    </div>
  );
}

/** Reads one thing: the part of the page `target` points at. Nothing shows if the browser can't speak. */
export function Listen({ target, name, className = '' }: { target: React.RefObject<HTMLElement | null>; /** What it reads, for a screen reader. */ name: string; className?: string }) {
  const id = React.useId(), r = useReading(), [can, setCan] = useState(false), [note, setNote] = useState('');
  useEffect(() => { setCan(canSpeak()); return () => { if (reading().by === id) stopReading(); }; }, [id]);
  if (!can) return null;
  const mine = r.on && r.by === id;
  const go = async () => { setNote(''); if (mine) return stopReading(); try { await readAloud(target.current ? wordsIn([target.current]) : [], { by: id }); } catch (e) { setNote(why(e)); } };
  return (
    <div className={className}>
      <button type="button" onClick={go} aria-label={mine ? 'Stop reading' : `Listen to ${name}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800">{mine ? <Square className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />} {mine ? 'Stop' : 'Listen'}</button>
      {note && <p role="alert" className="mt-1 text-xs text-amber-300">{note}</p>}
    </div>
  );
}
