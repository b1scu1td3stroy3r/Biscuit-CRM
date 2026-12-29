// packages/storage/src/callTranscriber.ts
//
// Turns a call into words with the browser's own speech recognition, and only
// where that runs on this computer (callGuard.ts): there's no cloud fallback.
//
// The microphone is us and the computer's sound is them, so each is listened to
// on its own and there's no guessing who said what. A browser that will only
// listen to one thing at a time gets both mixed together instead, and whoever
// was louder at the time is taken to be speaking.

import { listeningSupport, recogniser, Recogniser } from './callGuard';
import { Line, Span, SpeechMeter, Who } from './callReview';

const LONGEST = 3 * 60 * 60 * 1000;

export interface Sound { ctx: AudioContext; us?: MediaStream; them?: MediaStream; /** One recording with both sides on it. */ both?: MediaStream }
export interface Transcript { lines: Line[]; spans: Span[] }
export interface Transcriber { readonly spans: Span[]; stop(): Promise<Transcript> }
type Side = { who: Who; stream: MediaStream; meter?: SpeechMeter };

/** Watches the loudness by the sound's own clock: timers slow down when Biscuit isn't the window in front. */
function watch(ctx: AudioContext, stream: MediaStream, meter: SpeechMeter, t0: number): () => void {
  const source = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1), silent = ctx.createGain();
  silent.gain.value = 0;
  node.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    meter.push(Math.sqrt(sum / d.length), ctx.currentTime - t0, d.length / ctx.sampleRate);
  };
  source.connect(node); node.connect(silent); silent.connect(ctx.destination);
  return () => { node.onaudioprocess = null; source.disconnect(); node.disconnect(); silent.disconnect(); };
}

export async function transcribe(sound: Sound, o: { onLines: (lines: Line[]) => void; onStop: (why: string) => void }): Promise<Transcriber> {
  const S = recogniser(), support = await listeningSupport();
  if (!S || support.state !== 'ready') throw new Error('This browser can’t turn speech into words on this computer.');
  const { ctx } = sound, t0 = ctx.currentTime, clock = () => ctx.currentTime - t0, lines: Line[] = [], undo: (() => void)[] = [];
  const sides: Side[] = [];
  if (sound.us) sides.push({ who: 'us', stream: sound.us, meter: new SpeechMeter() });
  if (sound.them) sides.push({ who: 'them', stream: sound.them, meter: new SpeechMeter() });
  if (sound.both) sides.push({ who: 'unknown', stream: sound.both });
  for (const s of sides) if (s.meter) undo.push(watch(ctx, s.stream, s.meter, t0));

  let on = true, taken = 0, ears: { rec: Recogniser; ended: Promise<void>; track: MediaStreamTrack; keep: () => void }[] = [];
  const spansNow = (): Span[] => sides.flatMap((s) => (s.meter?.spans ?? []).map((x) => ({ who: s.who, ...x })));
  const loudest = (from: number, to: number): Who => { const [a, b] = ['us', 'them'].map((w) => sides.find((s) => s.who === w)?.meter?.between(from, to) ?? 0); return a === b ? 'unknown' : a > b ? 'us' : 'them'; };
  const letGo = () => { for (const f of undo.splice(0)) f(); for (const e of ears) { e.keep(); e.rec.onresult = e.rec.onerror = e.rec.onend = null; try { e.rec.abort(); } catch { /* already stopped */ } e.track.stop(); } ears = []; clearTimeout(limit); };
  const fail = (why: string) => { if (!on) return; on = false; letGo(); o.onStop(why); };
  const limit = setTimeout(() => fail('Stopped writing it down after three hours.'), LONGEST);

  const listen = (who: Who | 'louder', stream: MediaStream) => {
    const rec = new S(), track = stream.getAudioTracks()[0].clone();
    rec.processLocally = true;
    if (rec.processLocally !== true) { track.stop(); throw new Error('The browser wouldn’t keep speech on this computer, so nothing is being written down.'); }
    rec.lang = support.lang!; rec.continuous = true; rec.interimResults = true;
    let began: number | undefined, unfinished: { text: string; end: number } | undefined, startedAt = 0, quick = 0, done!: () => void;
    const ended = new Promise<void>((r) => { done = r; });
    const go = () => { startedAt = Date.now(); rec.start(track); };
    const add = (text: string, from: number, to: number) => {
      const at = Math.max(0, from - 0.5), end = Math.max(at + 0.5, to);
      lines.push({ who: who === 'louder' ? loudest(at, end) : who, text: text.slice(0, 2000), at, end });
      lines.sort((a, b) => a.at! - b.at!);
      began = unfinished = undefined;
      o.onLines([...lines]);
    };
    // Chrome can stop without ever calling the last sentence finished. Often it's the one that matters: "I'll send you a quote".
    const keep = () => { if (unfinished) add(unfinished.text, began ?? unfinished.end, unfinished.end); };
    rec.onresult = (e) => {
      const open: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = String(e.results[i][0]?.transcript || '').trim();
        if (!text) continue;
        began ??= clock();
        if (e.results[i].isFinal) add(text, began, clock());
        else open.push(text);
      }
      if (open.length) unfinished = { text: open.join(' '), end: clock() };
    };
    rec.onerror = (e) => {
      const why = e?.error;
      if (!on || why === 'no-speech') return;
      if (why === 'network') return fail('The browser tried to use the internet for this, so Biscuit CRM stopped it.');
      if (why !== 'aborted') return fail('The browser stopped listening, so nothing more is being written down.');
      // Starting one stopped the other: this browser only listens to one thing at a time.
      if (sides.length === 2 && who !== 'louder' && ++taken >= 2) queueMicrotask(oneEar);
    };
    rec.onend = () => {
      keep();
      began = undefined;
      if (!on || track.readyState !== 'live') { done(); if (on && who !== 'us') fail('The shared sound stopped, so nothing more is being written down.'); return; }
      quick = Date.now() - startedAt < 1000 ? quick + 1 : 0;
      if (quick > 5) return fail('The browser stopped listening, so nothing more is being written down.');
      try { go(); } catch { fail('The browser stopped listening, so nothing more is being written down.'); }
    };
    ears.push({ rec, ended, track, keep });
    go();
  };
  let mixed = false;
  const oneEar = () => {
    if (!on || mixed) return;
    mixed = true;
    for (const e of ears) { e.keep(); e.rec.onresult = e.rec.onerror = e.rec.onend = null; try { e.rec.abort(); } catch { /* already stopped */ } e.track.stop(); }
    ears = [];
    const out = ctx.createMediaStreamDestination(), sources = sides.map((s) => ctx.createMediaStreamSource(s.stream));
    for (const s of sources) s.connect(out);
    undo.push(() => { for (const s of sources) s.disconnect(); });
    // Let the browser finish with the last one first.
    setTimeout(() => { if (on) try { listen('louder', out.stream); } catch (e) { fail(e instanceof Error ? e.message : 'The browser stopped listening.'); } }, 300);
  };

  try { for (const s of sides) listen(s.who, s.stream); } catch (e) { on = false; letGo(); throw e; }
  return {
    get spans() { return spansNow(); },
    stop: async () => {
      const was = on;
      on = false;
      if (was) {
        // Asks for the last words, but doesn't wait long for them.
        for (const e of ears) try { e.rec.stop(); } catch { /* already stopped */ }
        await Promise.race([Promise.all(ears.map((e) => e.ended)), new Promise((r) => setTimeout(r, 3000))]);
        letGo();
      }
      return { lines: [...lines], spans: spansNow() };
    },
  };
}

// ---- a recording made earlier ----

export const MAX_RECORDING = 200 * 1024 * 1024;
/** Whether a stereo recording has a different person on each side. */
export function twoSides(left: Float32Array, right: Float32Array): boolean {
  let apart = 0, all = 0;
  for (let i = 0; i < left.length; i += 7) { const d = left[i] - (right[i] ?? 0); apart += d * d; all += left[i] * left[i] + (right[i] ?? 0) ** 2; }
  return all > 0 && apart / all > 0.2;
}

/** Plays a recording, silently, to the speech recognition. It takes as long as the call did. */
export async function transcribeFile(file: Blob, o: { onLines: (lines: Line[]) => void; onProgress: (seconds: number, of: number) => void; signal: AbortSignal }): Promise<Transcript & { seconds: number }> {
  if (file.size > MAX_RECORDING) throw new Error('That recording is over 200 MB, which is more than Biscuit CRM can open.');
  const ctx = new AudioContext();
  try {
    const audio = await file.arrayBuffer().then((b) => ctx.decodeAudioData(b)).catch(() => { throw new Error('The browser can’t open that recording. Try an MP3, M4A, WAV or WebM file.'); });
    await ctx.resume();
    const source = ctx.createBufferSource(), apart = audio.numberOfChannels === 2 && twoSides(audio.getChannelData(0), audio.getChannelData(1)), split = ctx.createChannelSplitter(2);
    source.buffer = audio; source.connect(split);
    const side = (n: number) => { const d = ctx.createMediaStreamDestination(); split.connect(d, n); return d.stream; };
    let both: MediaStream | undefined;
    if (!apart) { const d = ctx.createMediaStreamDestination(); source.connect(d); both = d.stream; }
    let stopped = '', finish!: () => void;
    const over = new Promise<void>((r) => { finish = r; });
    const t = await transcribe({ ctx, ...(apart ? { us: side(0), them: side(1) } : { both }) }, { onLines: o.onLines, onStop: (why) => { stopped = why; finish(); } });
    if (o.signal.aborted) finish();
    const began = ctx.currentTime, tick = setInterval(() => o.onProgress(Math.min(audio.duration, ctx.currentTime - began), audio.duration), 1000);
    source.onended = () => finish();
    o.signal.addEventListener('abort', () => finish(), { once: true });
    source.start();
    await over;
    clearInterval(tick);
    try { source.stop(); } catch { /* it had ended */ }
    const r = await t.stop();
    if (stopped && !r.lines.length) throw new Error(stopped);
    return { ...r, seconds: Math.round(o.signal.aborted ? ctx.currentTime - began : audio.duration) };
  } finally { ctx.close().catch(() => {}); }
}
