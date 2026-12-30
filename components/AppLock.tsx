'use client';

// Wraps the signed-in app. After the chosen time with no activity it either
// covers the screen until the passcode is entered, or signs out. Five wrong
// passcodes sign out. The locked state survives a reload, so refreshing the
// page doesn't get round it.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { stopReading } from '../lib/readAloud';
import { LOCKED_KEY, isIdle, loadLock, lockSoon, notePasscode, passcodeWait, verifyPin } from '../lib/appLock';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export default function AppLock({ children, onSignOut: signOut }: { children: React.ReactNode; onSignOut: () => Promise<void> }) {
  // Signing out always clears the lock, so the next sign-in starts unlocked.
  const onSignOut = useCallback(async () => { try { localStorage.removeItem(LOCKED_KEY); sessionStorage.removeItem(LOCKED_KEY); } catch {} await signOut(); }, [signOut]);
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const last = useRef(Date.now());
  const [soon, setSoon] = useState<'lock' | 'signout' | null>(null);

  const lockNow = useCallback(async () => {
    const s = loadLock();
    setSoon(null); stopReading();
    if (s.action === 'signout' || !s.pinHash) { await onSignOut(); return; }
    try { sessionStorage.setItem(LOCKED_KEY, '1'); localStorage.setItem(LOCKED_KEY, '1'); } catch {}
    setLocked(true);
  }, [onSignOut]);

  useEffect(() => {
    try { if (localStorage.getItem(LOCKED_KEY) === '1' && loadLock().pinHash) setLocked(true); } catch {}
    const mark = () => { last.current = Date.now(); setSoon(null); };
    ACTIVITY.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const timer = window.setInterval(() => {
      if (locked) return;
      const s = loadLock();
      if (isIdle(last.current, Date.now(), s)) lockNow();
      else if (lockSoon(last.current, Date.now(), s)) setSoon(s.action);
    }, 5_000);
    // Another tab locking locks this one too.
    const onStorage = (e: StorageEvent) => { if (e.key === LOCKED_KEY && e.newValue === '1') { setLocked(true); setSoon(null); stopReading(); } if (e.key === LOCKED_KEY && !e.newValue) setLocked(false); };
    window.addEventListener('storage', onStorage);
    return () => { ACTIVITY.forEach((e) => window.removeEventListener(e, mark)); window.clearInterval(timer); window.removeEventListener('storage', onStorage); };
  }, [locked, lockNow]);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const wait = passcodeWait();
    if (wait) return setError(`Too many wrong passcodes. Try again in ${Math.ceil(wait / 60_000)} min, or sign out.`);
    if (await verifyPin(pin, loadLock())) {
      try { localStorage.removeItem(LOCKED_KEY); sessionStorage.removeItem(LOCKED_KEY); } catch {}
      notePasscode(true); setLocked(false); setPin(''); last.current = Date.now();
      return;
    }
    // Counted in storage, not on the page, so reloading doesn't hand out five more tries.
    const left = notePasscode(false);
    setPin('');
    if (!left) {
      try { localStorage.removeItem(LOCKED_KEY); } catch {}
      await onSignOut();
      return;
    }
    setError(`That passcode isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left before you’re signed out.`);
  };

  return (
    <>
      <div aria-hidden={locked} inert={locked ? true : undefined} style={locked ? { filter: 'blur(12px)', pointerEvents: 'none', userSelect: 'none' } : undefined}>{children}</div>
      {soon && !locked && (
        <div role="alert" className="fixed inset-x-4 top-4 z-[95] mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400 bg-slate-900 p-4 text-sm text-slate-100 shadow-2xl">
          <span>Biscuit CRM will {soon === 'lock' ? 'lock' : 'sign you out'} in less than a minute. Press any key to stay.</span>
          <button type="button" onClick={() => { last.current = Date.now(); setSoon(null); }} className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950">I’m still here</button>
        </div>
      )}
      {locked && (
        <div role="dialog" aria-modal="true" aria-labelledby="app-lock-h" className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/90">
          <form onSubmit={unlock} className="w-full max-w-xs rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4 text-center">
            <Lock className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 id="app-lock-h" className="text-sm font-bold text-slate-100">Biscuit CRM is locked</h2>
            <p className="text-[11px] text-slate-400">Enter your passcode to carry on.</p>
            <input autoFocus type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
              aria-label="Passcode" className="w-full text-center tracking-[0.4em] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100" />
            {error && <p role="alert" className="text-[11px] text-rose-400">{error}</p>}
            <button type="submit" disabled={pin.length < 4} className="w-full py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold disabled:opacity-40">Unlock</button>
            <button type="button" onClick={() => onSignOut()} className="text-[11px] text-slate-400 underline">Sign out instead</button>
          </form>
        </div>
      )}
    </>
  );
}
