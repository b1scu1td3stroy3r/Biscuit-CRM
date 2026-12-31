// packages/storage/src/callGuard.ts
//
// Help during a call that feels wrong: questions with advice, and optional
// listening for scam wording.
//
// Listening uses the browser's own speech recognition and only when it runs on
// this computer. Many browsers send audio to a company's servers for this, so
// if on-device recognition isn't there, listening is off: there is no fallback.
// The words are checked as they arrive and dropped. No audio or transcript is
// saved, sent or shown to anyone else.

import { findScamWords, Sign } from './scamWords';

export interface CallQuestion { id: string; ask: string; stop: boolean; why: string }

/** `stop` ones are never asked for by a real caller, so one yes is enough. */
export const CALL_QUESTIONS: CallQuestion[] = [
  { id: 'code', stop: true, ask: 'Asked for a code, PIN or password?', why: 'Nobody genuine needs these, including your bank. A code sent to you is only for you.' },
  { id: 'remote', stop: true, ask: 'Wants to get onto your computer, or for you to install something?', why: 'They could see and do everything you can, including online banking.' },
  { id: 'move', stop: true, ask: 'Wants money moved, or paid to a new account?', why: 'Banks and the police never ask you to move money to keep it safe. Suppliers’ new details need checking on a number you already had.' },
  { id: 'gift', stop: true, ask: 'Wants gift cards, vouchers or cryptocurrency?', why: 'No real business or public body is paid this way.' },
  { id: 'secret', stop: true, ask: 'Told you not to hang up, or not to tell anyone?', why: 'This is only ever to stop you checking.' },
  { id: 'rush', stop: false, ask: 'Rushing or threatening you?', why: 'A real problem will still be there in ten minutes.' },
  { id: 'surprise', stop: false, ask: 'Rang out of the blue about a problem you didn’t know about?', why: 'Look into it yourself instead of through the caller.' },
  { id: 'details', stop: false, ask: 'Fishing for details they should already have?', why: 'Don’t fill in the gaps for them. Ask them to tell you.' },
];

export function callAdvice(yes: Iterable<string>): { level: 'stop' | 'check' | 'none'; reasons: CallQuestion[] } {
  const chosen = new Set(yes);
  const reasons = CALL_QUESTIONS.filter((q) => chosen.has(q.id));
  return { level: reasons.some((r) => r.stop) || reasons.length >= 2 ? 'stop' : reasons.length ? 'check' : 'none', reasons };
}

// ---- listening ----

export interface Recogniser {
  processLocally: boolean; lang: string; continuous: boolean; interimResults: boolean;
  start(track?: MediaStreamTrack): void; stop(): void; abort(): void;
  onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null;
}
export interface RecogniserClass {
  new (): Recogniser; prototype: Recogniser;
  available(o: { langs: string[]; processLocally: boolean }): Promise<string>;
  install(o: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}

const LANGS = ['en-GB', 'en-US'];

/** Only browsers that can promise to keep speech on the computer count. */
export function recogniser(): RecogniserClass | null {
  const g = globalThis as any;
  const S = g.SpeechRecognition || g.webkitSpeechRecognition;
  return typeof S === 'function' && typeof S.available === 'function' && typeof S.install === 'function' && 'processLocally' in S.prototype ? S : null;
}

export type Listening = { state: 'ready' | 'download' | 'downloading' | 'unsupported'; lang?: string };

export async function listeningSupport(): Promise<Listening> {
  const S = recogniser();
  if (!S) return { state: 'unsupported' };
  let next: Listening = { state: 'unsupported' };
  for (const lang of LANGS) {
    const found = await S.available({ langs: [lang], processLocally: true }).catch(() => 'unavailable');
    if (found === 'available') return { state: 'ready', lang };
    if (next.state === 'unsupported' && (found === 'downloadable' || found === 'downloading')) next = { state: found === 'downloading' ? 'downloading' : 'download', lang };
  }
  return next;
}

/** Fetches the browser's speech model for one language. Only called when the person asks. */
export async function downloadSpeech(lang: string): Promise<boolean> {
  const S = recogniser();
  return S ? !!(await S.install({ langs: [lang], processLocally: true }).catch(() => false)) : false;
}

export interface Listener { stop(): void }
const TOO_LONG = 60 * 60 * 1000;

/**
 * Listens and reports each new kind of warning sign once. With a track it hears
 * only that (the caller, from the computer's sound); without one, the microphone.
 */
export async function listenForScams(o: { track?: MediaStreamTrack; onSign: (s: Sign) => void; onStop: (why: string | null) => void; /** Words are getting through. Some browsers say they're ready and never make any out. */ onWords?: () => void }): Promise<Listener> {
  const S = recogniser();
  const support = await listeningSupport();
  if (!S || support.state !== 'ready') throw new Error('This browser can’t recognise speech on this computer, so listening is off.');
  const rec = new S();
  rec.processLocally = true;
  if (rec.processLocally !== true) throw new Error('The browser wouldn’t keep speech on this computer, so listening is off.');
  rec.lang = support.lang!;
  rec.continuous = true;
  // Unfinished sentences too: someone who never pauses never finishes one.
  rec.interimResults = true;

  let on = true, before = '', quickEnds = 0, startedAt = 0;
  const told = new Set<string>();
  const finish = (why: string | null) => {
    if (!on) return;
    on = false;
    before = '';
    clearTimeout(limit);
    rec.onresult = rec.onend = rec.onerror = null;
    try { rec.abort(); } catch { /* already stopped */ }
    o.track?.stop();
    o.onStop(why);
  };
  // Without this, it said it was listening while the browser was still asking to use the microphone.
  if (!o.track) (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
  const go = () => { startedAt = Date.now(); if (o.track) rec.start(o.track); else rec.start(); };
  const limit = setTimeout(() => finish('Stopped after an hour.'), TOO_LONG);

  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const now = String(e.results[i][0]?.transcript || '').slice(0, 2000);
      if (now.trim()) o.onWords?.();
      // The last few words are kept so a phrase split across two results is still caught.
      for (const s of findScamWords(`${before} ${now}`)) if (!told.has(s.id)) { told.add(s.id); o.onSign(s); }
      if (e.results[i].isFinal) before = now.split(/\s+/).slice(-15).join(' ');
    }
  };
  rec.onerror = (e) => { if (!['no-speech', 'aborted', 'network'].includes(e?.error)) finish('The browser stopped listening.'); else if (e.error === 'network') finish('The browser tried to use the internet for this, so Biscuit CRM stopped it.'); };
  // Browsers end a session after a pause; carry on, unless it keeps ending at once.
  rec.onend = () => {
    if (!on) return;
    if (o.track && o.track.readyState !== 'live') return finish('The shared sound stopped.');
    quickEnds = Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
    if (quickEnds > 5) return finish('The browser stopped listening.');
    try { go(); } catch { finish('The browser stopped listening.'); }
  };
  o.track?.addEventListener('ended', () => finish('The shared sound stopped.'));
  try { go(); } catch (err) { finish(null); throw err; }
  return { stop: () => finish(null) };
}
