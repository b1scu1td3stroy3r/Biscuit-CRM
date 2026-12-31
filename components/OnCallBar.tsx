'use client';

import React, { useEffect, useState } from 'react';
import { PhoneCall } from 'lucide-react';

/** On every other screen during a call: who it's with, how long it's been, and the way back to its notes. */
export default function OnCallBar({ call, onBack }: { call: { name: string; startedAt: number }; onBack: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - call.startedAt) / 1000));
  return (
    <div role="region" aria-label="Your call" className="fixed bottom-4 left-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-xl border border-emerald-500/50 bg-slate-900 px-4 py-2.5 shadow-2xl">
      <PhoneCall className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
      <span className="min-w-0 truncate text-sm text-white">On a call with <b>{call.name}</b></span>
      <span className="font-mono text-sm text-emerald-300" aria-hidden="true">{String(Math.floor(s / 60)).padStart(2, '0')}:{String(s % 60).padStart(2, '0')}</span>
      <button type="button" onClick={onBack} className="shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-600">Back to the call</button>
    </div>
  );
}
