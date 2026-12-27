'use client';

// Buttons that ask the browser's own AI for help with wording. Nothing shows in
// a browser without one.

import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { AiState, aiState, getAi } from '../packages/storage/src/askAi';

export default function BrowserAi({ children, what }: { children: (run: (job: (signal: AbortSignal) => Promise<void>) => void, busy: boolean) => React.ReactNode; what: string }) {
  const [ai, setAi] = useState<AiState>('none'), [busy, setBusy] = useState(''), [error, setError] = useState(''), stop = useRef<AbortController | null>(null);
  useEffect(() => { let on = true; aiState().then((s) => on && setAi(s)); return () => { on = false; stop.current?.abort(); }; }, []);
  if (ai === 'none') return null;
  const run = async (job: (signal: AbortSignal) => Promise<void>) => {
    if (busy) return;
    const c = (stop.current = new AbortController());
    setBusy('Writing…'); setError('');
    try { await job(c.signal); } catch (e) { if (!c.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    if (!c.signal.aborted) setBusy('');
  };
  const download = async () => {
    setBusy('Getting your browser’s AI…'); setError('');
    try { await getAi((p) => setBusy(`Getting your browser’s AI: ${Math.round(p * 100)}%`)); setAi('ready'); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy('');
  };
  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-xs text-slate-300">
      <p className="flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 text-amber-300" /> {what} <span className="text-slate-400">Your browser’s own AI does it on this computer. Read it before you use it.</span></p>
      {ai === 'ready' ? children(run, !!busy) : <button type="button" onClick={download} disabled={!!busy} className="text-amber-300 underline">Get it. It’s free, but it’s a download of several gigabytes.</button>}
      {busy && <p role="status" className="text-slate-400">{busy}</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}
