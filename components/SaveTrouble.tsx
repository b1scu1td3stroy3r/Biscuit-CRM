'use client';

// Three things nobody should have to find out for themselves:
// - the browser couldn't keep a change (packages/storage/src/saveTrouble.ts)
// - another tab has brought in a newer Biscuit
// - a newer Biscuit has gone live since this page was opened

import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { BUILD, isNewer } from '../lib/build';
import { hasRoom, NEWER_TAB_EVENT, SAVE_TROUBLE_EVENT } from '../packages/storage/src/saveTrouble';

const EVERY = 2 * 60 * 60_000;
const LATER = 12 * 60 * 60_000;

export default function SaveTrouble() {
  const [trouble, setTrouble] = useState<null | 'failed' | 'checking' | 'still' | 'room'>(null);
  useEffect(() => {
    const on = () => setTrouble('failed');
    window.addEventListener(SAVE_TROUBLE_EVENT, on);
    return () => window.removeEventListener(SAVE_TROUBLE_EVENT, on);
  }, []);
  if (!trouble) return null;
  const again = async () => { setTrouble('checking'); setTrouble((await hasRoom()) ? 'room' : 'still'); };
  // Above pop-ups: what wasn't saved is usually in one, and it's still there to save again.
  return (
    <div role="alert" className={`fixed inset-x-3 top-3 z-[70] mx-auto max-w-xl rounded-xl border p-4 text-sm shadow-2xl ${trouble === 'room' ? 'border-emerald-500/50 bg-emerald-950 text-emerald-100' : 'border-rose-500/60 bg-rose-950 text-rose-100'}`}>
      {trouble === 'room' ? (
        <p><b>There’s room again.</b> Now save your last change once more, and check it’s there.</p>
      ) : (
        <>
          <p className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4 shrink-0" /> Your last change wasn’t saved</p>
          <p className="mt-1">This computer couldn’t keep it, most likely because its disk is full. {trouble === 'still' ? 'It still can’t. Delete some files or empty the bin, then check again.' : 'Free up some space, then save it again.'} Don’t close this page first: what you typed may still be on it.</p>
        </>
      )}
      <div className="mt-3 flex justify-end gap-2">
        {trouble !== 'room' && <button type="button" onClick={again} disabled={trouble === 'checking'} className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-bold text-white">{trouble === 'checking' ? 'Checking…' : 'Check for space'}</button>}
        <button type="button" onClick={() => setTrouble(null)} className="rounded-lg px-3 py-1.5 text-xs font-semibold underline">Close</button>
      </div>
    </div>
  );
}

export function NewerBiscuit() {
  const [newer, setNewer] = useState<null | 'tab' | 'live'>(null);
  const [until, setUntil] = useState(0);
  useEffect(() => {
    const tab = () => setNewer('tab');
    window.addEventListener(NEWER_TAB_EVENT, tab);
    let last = Date.now();
    const look = async () => {
      if (!BUILD || !navigator.onLine || document.hidden || Date.now() - last < EVERY) return;
      last = Date.now();
      const live = await fetch('/api/version', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (isNewer(live?.build)) setNewer((n) => n ?? 'live');
    };
    const timer = setInterval(look, 60_000);
    window.addEventListener('focus', look);
    return () => { window.removeEventListener(NEWER_TAB_EVENT, tab); window.removeEventListener('focus', look); clearInterval(timer); };
  }, []);
  if (!newer || (newer === 'live' && Date.now() < until)) return null;
  // Never reloads by itself: somebody may be halfway through an invoice.
  return (
    <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-100">
      <span className="flex items-center gap-2">
        <RefreshCw className="h-4 w-4 shrink-0" />
        {newer === 'tab' ? 'Biscuit CRM was updated in another tab. Save what you’re doing, then reload this one before you carry on.' : 'There’s a newer Biscuit CRM. Save what you’re doing, then reload to use it.'}
      </span>
      <span className="flex shrink-0 gap-2">
        {newer === 'live' && <button type="button" onClick={() => setUntil(Date.now() + LATER)} className="px-2 py-1 underline">Later</button>}
        <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-sky-600 px-3 py-1 font-bold text-white">Reload</button>
      </span>
    </div>
  );
}
