// lib/dictate.ts
//
// Speak instead of type, only where the browser promises to turn speech into
// words on this computer. The same rule as listening for scam calls.

import { listeningSupport, recogniser } from '../packages/storage/src/callGuard';

/** Joins what was said to what's already there: a space where one's needed, and a capital after a full stop. */
export function joinSaid(before: string, said: string): string {
  const s = said.trim();
  if (!s) return '';
  const start = !before.trim() || /[.!?]\s*$|\n\s*$/.test(before);
  return `${before && !/\s$/.test(before) ? ' ' : ''}${start ? s[0].toUpperCase() + s.slice(1) : s}`;
}

export async function dictate(o: { onWords: (words: string) => void; onStop: (why: string | null) => void }): Promise<() => void> {
  const S = recogniser(), support = await listeningSupport();
  if (!S || support.state !== 'ready') throw new Error('This browser can’t turn speech into words on this computer.');
  const rec = new S();
  rec.processLocally = true;
  if (rec.processLocally !== true) throw new Error('The browser wouldn’t keep speech on this computer, so dictation is off.');
  rec.lang = support.lang!; rec.continuous = true; rec.interimResults = false;
  let on = true, quick = 0, began = 0;
  const finish = (why: string | null) => { if (!on) return; on = false; rec.onresult = rec.onend = rec.onerror = null; try { rec.stop(); } catch {} o.onStop(why); };
  const go = () => { began = Date.now(); rec.start(); };
  rec.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) { const w = String(e.results[i][0]?.transcript || '').slice(0, 2000); if (w.trim()) o.onWords(w); } };
  rec.onerror = (e) => {
    if (e?.error === 'not-allowed') finish('The browser needs your permission to use the microphone.');
    else if (e?.error === 'network') finish('The browser tried to use the internet for this, so Biscuit CRM stopped it.');
    else if (!['no-speech', 'aborted'].includes(e?.error)) finish('The browser stopped listening.');
  };
  // Browsers end a session after a pause; carry on, unless it keeps ending at once.
  rec.onend = () => { if (!on) return; quick = Date.now() - began < 1000 ? quick + 1 : 0; if (quick > 5) return finish('The browser stopped listening.'); try { go(); } catch { finish('The browser stopped listening.'); } };
  try { go(); } catch (e) { finish(null); throw e; }
  return () => finish(null);
}
