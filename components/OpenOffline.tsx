'use client';

// Keeps Biscuit CRM able to open with no connection (lib/offline.ts), and says so
// under Backups.

import React, { useEffect, useState } from 'react';
import { dayHere } from '../packages/storage/src/country';
import { ukDate } from '../packages/storage/src/invoicing';
import { isSample } from '../packages/storage/src/workspace';
import { keepOffline, Offline, offlineNow, onOffline, setOffline } from '../lib/offline';

/** Once Biscuit CRM has settled, so it's never what makes it slow to open. */
const AFTER = 8_000, AGAIN = 6 * 3_600_000;

export function KeepOffline() {
  useEffect(() => {
    // Not in development, where the files change all the time, nor for somebody having a look round or saving data.
    if (process.env.NODE_ENV !== 'production' || isSample() || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const go = () => void keepOffline(), t = setTimeout(go, AFTER), every = setInterval(go, AGAIN);
    window.addEventListener('online', go);
    return () => { clearTimeout(t); clearInterval(every); window.removeEventListener('online', go); };
  }, []);
  return null;
}

export default function OpenOffline() {
  const [s, setS] = useState<Offline | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { const look = () => void offlineNow().then(setS); look(); return onOffline(look); }, []);
  if (!s || isSample()) return null;
  const turn = async (on: boolean) => { setBusy(true); try { await setOffline(on); } finally { setBusy(false); } };
  const day = (t: number) => ukDate(dayHere(t));
  const says = {
    cant: 'This browser can’t open Biscuit CRM with no connection. Private windows can’t either.',
    off: 'Turned off on this computer.',
    none: 'Not ready yet. It saves what it needs a few seconds after Biscuit CRM opens.',
    saving: 'Getting ready. This takes a few seconds.',
    ready: s.at === 'ready' ? `Ready. Saved on ${day(s.when)}.` : '',
    failed: s.at === 'failed' && s.when ? `Ready, with the version from ${day(s.when)}. The newest couldn’t be saved, so it’ll try again.` : 'It couldn’t be saved, so it’ll try again. This computer may be short of space.',
  }[s.at];
  return (
    <section aria-label="Opening with no connection" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <h4 className="text-xs font-bold text-slate-100">Opening with no connection</h4>
      <p role="status" className="text-xs text-slate-300">{says}</p>
      <p className="text-[11px] text-slate-400">Your records are on this computer already. This keeps Biscuit CRM itself here too, so it opens when the internet’s down. Emails, sharing with your team and online backups wait until you’re back.</p>
      {s.at !== 'cant' && <button type="button" disabled={busy} onClick={() => turn(s.at === 'off')} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50">{s.at === 'off' ? 'Turn it on' : 'Turn it off'}</button>}
    </section>
  );
}
