'use client';

// Shown on every screen of the sample business. Leaving signs out; the gate
// then deletes the sample workspace (WorkspaceGate.tsx).

import React, { useState } from 'react';
import { isSample } from '../packages/storage/src/workspace';

export default function SampleBanner({ onLeave }: { onLeave: () => Promise<void> | void }) {
  const [leaving, setLeaving] = useState(false);
  if (!isSample()) return null;
  return (
    <section aria-label="Sample business" className="sm:sticky top-0 z-40 mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/60 bg-slate-950 px-4 py-3">
      <p className="text-sm text-slate-200"><strong className="text-amber-300">This is a sample business.</strong> Try anything. Nothing here is real, and it’s all deleted when you leave.</p>
      <button disabled={leaving} onClick={async () => { setLeaving(true); await onLeave(); }} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60">{leaving ? 'One moment…' : 'Start with my own business'}</button>
    </section>
  );
}
