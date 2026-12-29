'use client';

// Settings for the screen lock: how long before it locks, and lock with a
// passcode or sign out. The passcode stays on this computer.

import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { loadIdentity } from '../packages/storage/src/identity';
import { IDLE_CHOICES, LockSettings, hashPin, loadLock, pinProblem, saveLock } from '../lib/appLock';

export default function AppLockSettings() {
  const [s, setS] = useState<LockSettings>(() => loadLock());
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    setMsg(null);
    let next: LockSettings = { ...s };
    if (pin || pin2) {
      const p = pinProblem(pin);
      if (p) return setMsg({ ok: false, text: p });
      if (pin !== pin2) return setMsg({ ok: false, text: 'The two passcodes don’t match.' });
      next = { ...next, ...(await hashPin(pin)) };
    }
    if (next.action === 'lock' && !next.pinHash) return setMsg({ ok: false, text: 'Set a passcode to lock, or choose Sign out.' });
    saveLock(next);
    setS(next); setPin(''); setPin2('');
    setMsg({ ok: true, text: next.idleMinutes ? `Saved. After ${next.idleMinutes} minutes with no activity Biscuit CRM will ${next.action === 'lock' ? 'lock' : 'sign out'}.` : 'Saved. The screen lock is off.' });
  };

  const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100';
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3" aria-labelledby="lock-h">
      <h3 id="lock-h" className="text-sm font-bold text-slate-100 flex items-center gap-2"><Lock className="w-4 h-4 text-amber-400" /> Screen lock on this computer</h3>
      <p className="text-[11px] text-slate-400">Stops someone using Biscuit CRM on a computer you’ve walked away from. It doesn’t encrypt what’s kept in this browser, so on a shared computer also use Remove my data from this computer (above) when you’re done.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-[11px] font-semibold text-slate-400">After no activity for
          <select value={s.idleMinutes} onChange={(e) => setS({ ...s, idleMinutes: Number(e.target.value) })} className={`${input} mt-1`}>
            {IDLE_CHOICES.map((m) => <option key={m} value={m}>{m ? `${m} minutes` : 'Never (off)'}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-400">Then
          <select value={s.action} onChange={(e) => setS({ ...s, action: e.target.value as LockSettings['action'] })} className={`${input} mt-1`}>
            <option value="lock">Lock with a passcode</option>
            <option value="signout">Sign out</option>
          </select>
        </label>
        {s.action === 'lock' && (
          <>
            <label className="text-[11px] font-semibold text-slate-400">{s.pinHash ? 'New passcode (leave blank to keep)' : 'Passcode (4 to 12 digits)'}
              <input type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))} className={`${input} mt-1`} />
            </label>
            <label className="text-[11px] font-semibold text-slate-400">Passcode again
              <input type="password" inputMode="numeric" autoComplete="new-password" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 12))} className={`${input} mt-1`} />
            </label>
          </>
        )}
      </div>
      <p className="text-[10px] text-slate-500">Five wrong passcodes sign you out. {loadIdentity()?.provider === 'local' ? 'You sign in with just your name, so Biscuit CRM asks for this passcode then too. There’s no way to reset a forgotten one: you’d start again from a backup.' : 'Forgotten it? Sign out and back in, then set a new one here.'}</p>
      <div className="flex items-center gap-3">
        <button type="button" onClick={save} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">Save</button>
        {msg && <p role="status" className={`text-[11px] ${msg.ok ? 'text-emerald-300' : 'text-rose-400'}`}>{msg.text}</p>}
      </div>
    </section>
  );
}
