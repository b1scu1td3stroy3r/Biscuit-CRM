'use client';

// "Something feels off": quick questions during a call, what to say, and
// optional listening that stays on this computer (packages/storage/src/callGuard.ts).

import ReportTo from './ReportTo';
import { helpHere } from '../packages/storage/src/countryHelp';
import React, { useEffect, useRef, useState } from 'react';
import { Ear, PhoneOff, ShieldAlert, Square, X } from 'lucide-react';
import { callAdvice, CALL_QUESTIONS, downloadSpeech, Listener, Listening, listeningSupport, listenForScams } from '../packages/storage/src/callGuard';
import { Sign } from '../packages/storage/src/scamWords';
import { db } from '../packages/storage/src/db';
import { isUnproven } from '../packages/storage/src/scamDomains';
import ScamReport from './ScamReport';
import { findContactByNumber } from '../packages/storage/src/telephony';

interface Props {
  /** Who the number matched, if anyone. A match proves nothing: caller ID can be faked. */
  who?: string;
  /** The number already on their record, to ring back on. */
  numberHeld?: string;
  /** The number they're ringing from, and the name that came with it. Without one, it's asked for. */
  number?: string;
  callerName?: string;
  /** On the call screen: ends and logs the call as one that felt wrong. The window stays, to help report it. */
  onHungUp?: () => void;
  onClose: () => void;
}

export default function CallScamHelper({ who: knownWho, numberHeld: knownNumber, number, callerName, onHungUp, onClose }: Props) {
  const help = helpHere();
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<{ who: string; held?: string } | null>(null);
  useEffect(() => {
    let on = true;
    if (typed.replace(/\D/g, '').length < 10) { setFound(null); return; }
    db.contacts.toArray().then((all) => { const c = findContactByNumber(all, typed); if (on) setFound(c ? { who: c.company || c.name, held: isUnproven(c) ? undefined : c.phone } : null); }).catch(() => {});
    return () => { on = false; };
  }, [typed]);
  const who = knownWho ?? found?.who, numberHeld = knownNumber ?? found?.held, asks = !knownWho && !number;
  const [yes, setYes] = useState<Set<string>>(new Set());
  const [support, setSupport] = useState<Listening | null>(null);
  const [told, setTold] = useState(false);
  const [heard, setHeard] = useState<Sign[]>([]);
  const [state, setState] = useState<'off' | 'busy' | 'on'>('off');
  const [note, setNote] = useState('');
  const [words, setWords] = useState(false);
  // Kept open once opened: it used to fold shut when a download or the listening ended, hiding what happened.
  const [showListen, setShowListen] = useState(false);
  const listener = useRef<Listener | null>(null);
  const gone = useRef(false);
  const close = useRef<HTMLButtonElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;

  useEffect(() => {
    gone.current = false;
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    listeningSupport().then((s) => { if (!gone.current) setSupport(s); }).catch(() => setSupport({ state: 'unsupported' }));
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closing.current(); };
    window.addEventListener('keydown', key);
    // Never leave a microphone open behind a closed window.
    return () => { gone.current = true; listener.current?.stop(); listener.current = null; window.removeEventListener('keydown', key); back?.focus?.(); };
  }, []);

  /** Set once they've hung up: the window then helps them report it. */
  const [ended, setEnded] = useState<Date | null>(null);
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (ended) top.current?.focus(); }, [ended]);
  const hungUp = () => { listener.current?.stop(); setEnded(new Date()); onHungUp?.(); };

  const { level, reasons } = callAdvice(yes);
  const serious = level === 'stop' || heard.some((s) => s.level === 'danger');

  const start = async (from: 'computer' | 'room') => {
    setState('busy');
    setNote('');
    setWords(false);
    let track: MediaStreamTrack | undefined;
    try {
      if (from === 'computer') {
        const shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        shared.getVideoTracks().forEach((t) => t.stop());
        track = shared.getAudioTracks()[0];
        if (!track) throw new Error('No sound was shared. Try again and tick “Share system audio” or “Share tab audio”.');
      }
      if (gone.current) { track?.stop(); return; }
      const l = await listenForScams({ track, onWords: () => setWords(true), onSign: (s) => setHeard((h) => [...h, s]), onStop: (why) => { listener.current = null; setState('off'); setTold(false); if (why) setNote(why); } });
      if (gone.current) { l.stop(); return; }
      listener.current = l;
      setState('on');
    } catch (err) {
      track?.stop();
      if (gone.current) return;
      setState('off');
      setNote(err instanceof Error && err.name === 'NotAllowedError' ? 'You didn’t allow the sound, so nothing is being listened to.' : err instanceof Error ? err.message : 'Listening couldn’t start.');
    }
  };

  if (ended) return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 md:items-center md:p-6">
      <div role="dialog" aria-modal="true" aria-labelledby="scam-report-title" className="max-h-[92vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 md:rounded-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 ref={top} tabIndex={-1} id="scam-report-title" className="flex items-center gap-2 text-lg font-bold text-white focus:outline-hidden"><ShieldAlert className="h-5 w-5 text-amber-400" /> Report the call</h2>
            <p className="text-sm text-slate-300">Well done for hanging up. Here’s what to do next, and a report ready to use.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        <ScamReport at={ended} number={number || typed || undefined} matches={who} signs={[...reasons.map((r) => r.ask.replace(/\?$/, '')), ...heard.map((s) => s.title)]} />
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 md:items-center md:p-6" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="scam-call-title" className="max-h-[92vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 md:rounded-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="scam-call-title" className="flex items-center gap-2 text-lg font-bold text-white"><ShieldAlert className="h-5 w-5 text-amber-400" /> Does this call feel wrong?</h2>
            <p className="text-sm text-slate-300">You can hang up on anyone. A genuine caller won’t mind you ringing back.</p>
          </div>
          <button ref={close} onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>

        {/* Pinned, so it's seen however far down the questions someone has got. */}
        <div role="status" className="sticky -top-5 z-10">
          {(level !== 'none' || heard.length > 0) && (
            <div className={`rounded-xl border p-3 shadow-lg ${serious ? 'border-rose-500 bg-rose-950' : 'border-amber-500/60 bg-slate-950'}`}>
              <p className={`flex items-center gap-2 text-base font-bold ${serious ? 'text-rose-100' : 'text-amber-200'}`}>{serious ? <><PhoneOff className="h-4 w-4" /> Hang up on your phone now</> : 'Be careful: check before doing anything'}</p>
              <p className="text-sm text-slate-100">Say: “I’ll ring you back on the number we have.”</p>
              {serious && <button type="button" onClick={hungUp} className="mt-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-500">I’ve hung up</button>}
            </div>
          )}
        </div>

        {asks && (
          <label className="block text-xs font-semibold text-slate-200">What number are they ringing from? <span className="font-normal text-slate-400">It isn’t saved.</span>
            <input type="tel" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" maxLength={30} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-sm font-normal text-slate-100" />
          </label>
        )}
        {number && <p className="text-sm text-slate-200">On the phone: <strong className="text-white">{who || callerName || 'somebody not in your records'}</strong>, from <span className="font-mono">{number}</span></p>}
        {!who && (number || typed.replace(/\D/g, '').length >= 10) && <p className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-300">That number isn’t on any of your customers.</p>}
        {who && <p className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-300">The number matches <strong className="text-white">{who}</strong>, but that doesn’t prove it’s them. Caller ID can be faked.</p>}

        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-semibold text-slate-200">Has the caller…</legend>
          {CALL_QUESTIONS.map((q) => (
            <label key={q.id} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${yes.has(q.id) ? 'border-rose-500/50 bg-rose-500/10 text-white' : 'border-slate-800 text-slate-200 hover:bg-slate-800/60'}`}>
              <input type="checkbox" checked={yes.has(q.id)} onChange={(e) => setYes((s) => { const n = new Set(s); if (e.target.checked) n.add(q.id); else n.delete(q.id); return n; })} className="mt-1" /> {q.ask}
            </label>
          ))}
        </fieldset>

          {(level !== 'none' || heard.length > 0) && (
            <div className={`space-y-2 rounded-xl border p-3 ${serious ? 'border-rose-500/50 bg-rose-500/10' : 'border-amber-500/40 bg-amber-500/5'}`}>
              <p className="text-sm font-semibold text-slate-100">Why</p>
              <ul className="space-y-1 text-xs text-slate-200">
                {reasons.map((r) => <li key={r.id}>{r.why}</li>)}
                {heard.map((s) => <li key={s.id}><strong>Heard: {s.title.toLowerCase()}.</strong> {s.why}</li>)}
              </ul>
              <p className="text-xs text-slate-300">
                {numberHeld ? <>The number on their record is <strong className="font-mono text-white">{numberHeld}</strong>. </> : 'Find the number yourself, on an old bill or their website typed in by hand. '}
                Don’t use one the caller gives you. For your bank, ring {help.bank}.
              </p>
            </div>
          )}

        <details className="rounded-xl border border-slate-800 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-200">Already told them something, or paid?</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-300">
            <li><strong>Paid or gave bank details:</strong> ring your bank straight away, on {help.bank}.</li>
            <li><strong>Gave a password or code:</strong> change that password now, and sign out everywhere.</li>
            <li><strong>Let them onto your computer:</strong> turn off its internet, then get IT to look before you use it again.</li>
            {help.report.map((r) => <li key={r.text}><ReportTo to={r} /></li>)}
          </ul>
        </details>

        <details className="rounded-xl border border-slate-800 p-3" open={showListen || state !== 'off'} onToggle={(e) => setShowListen(e.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-200">Listen for warning signs (optional)</summary>
          <div className="mt-2 space-y-2 text-xs text-slate-300">
            {!support && <p>Checking this browser…</p>}
            {support?.state === 'unsupported' && <p>This browser can’t recognise speech without sending it to a company’s servers, so Biscuit CRM won’t listen here. Up-to-date Chrome or Edge on a computer may be able to. The questions above work everywhere.</p>}
            {support?.state === 'downloading' && <p>The browser is still downloading what it needs. Try again in a few minutes.</p>}
            {support?.state === 'download' && (
              <>
                <p>Your browser needs to download its speech recognition first. After that it works on this computer.</p>
                <button type="button" disabled={state === 'busy'} onClick={async () => { setState('busy'); const ok = await downloadSpeech(support.lang!); const now = await listeningSupport(); if (gone.current) return; setSupport(now); setState('off'); if (!ok) setNote('The download didn’t finish.'); }} className="rounded-lg border border-slate-700 px-3 py-1.5 font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50">{state === 'busy' ? 'Downloading…' : 'Download it'}</button>
              </>
            )}
            {support?.state === 'ready' && (
              <>
                <p>Your browser turns speech into words on this computer, and Biscuit CRM checks them for things scammers say. Nothing is recorded, saved, sent, or shown to your manager. It misses things, so silence isn’t an all-clear.</p>
                {state !== 'on' && <label className="flex items-start gap-2 text-slate-200"><input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} className="mt-0.5" /> I’ve told everyone on the call that software is listening for signs of fraud.</label>}
                {state === 'on' && <p role="status" className={words ? 'text-emerald-300' : 'font-semibold text-amber-300'}>{words ? 'Words are getting through.' : 'No words are getting through yet, so don’t rely on this. If it stays like this, stop and use the questions above.'}</p>}
                {state === 'on' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-rose-300"><Ear className="h-4 w-4 animate-pulse" /> Listening on this computer</span>
                    <button type="button" onClick={() => listener.current?.stop()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 font-bold text-slate-100 hover:bg-slate-800"><Square className="h-3.5 w-3.5" /> Stop listening</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!told || state === 'busy'} onClick={() => start('room')} className="rounded-lg border border-indigo-400 px-3 py-1.5 font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50">It’s on a phone, on speaker</button>
                    <button type="button" disabled={!told || state === 'busy'} onClick={() => start('computer')} className="rounded-lg border border-indigo-400 px-3 py-1.5 font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50">It’s on this computer, like Teams</button>
                  </div>
                )}
                <p className="text-slate-400">A phone on speaker uses the microphone, so it hears everyone in the room. On this computer, only the caller’s side is listened to: share the sound when asked.</p>
              </>
            )}
            {note && <p role="status" className="text-amber-300">{note}</p>}
          </div>
        </details>
      </div>
    </div>
  );
}
