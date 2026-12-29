'use client';

import React, { useEffect, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { connectGoogle, ensureGoogleSession, GOOGLE_LOST_EVENT, googleIsLost } from '../packages/storage/src/googleSession';
import { loadIdentity } from '../packages/storage/src/identity';
import { isSample } from '../packages/storage/src/workspace';

/** Says when Google has ended the sign-in, so nobody finds out from a missing backup. */
export default function DisconnectedBanner() {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (loadIdentity()?.provider !== 'google' || isSample()) return;
    const read = () => setLost(googleIsLost());
    const check = () => { if (navigator.onLine) ensureGoogleSession().then(read); };
    window.addEventListener(GOOGLE_LOST_EVENT, read);
    window.addEventListener('focus', check);
    check();
    return () => { window.removeEventListener(GOOGLE_LOST_EVENT, read); window.removeEventListener('focus', check); };
  }, []);
  if (!lost) return null;
  return (
    <div role="alert" className="mb-3 px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <CloudOff className="w-4 h-4 shrink-0" />
        Google has disconnected Biscuit CRM. Your records are safe on this computer, but backups, team sync, email and your calendar are paused until you reconnect.
      </span>
      <button onClick={connectGoogle} className="shrink-0 px-3 py-1 rounded-lg bg-rose-500 text-white font-bold">Reconnect Google</button>
    </div>
  );
}
