'use client';

// Passcodes for people who sign in with only a name. Asking for one before
// their data opens, and offering to set one. The rules are in lib/appLock.ts.

import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { hashPin, loadLock, notePasscode, passcodeWait, pinProblem, saveLock, verifyPin } from '../lib/appLock';

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 12);
const input = 'w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-slate-100';
const main = 'px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-sm font-bold';
const quiet = 'px-3 py-2 text-xs text-slate-400 underline hover:text-slate-200';

function Card({ title, children, onSubmit }: { title: string; children: React.ReactNode; onSubmit: (e: React.FormEvent) => void }) {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6 py-14">
      <form onSubmit={onSubmit} aria-label={title} className="w-full max-w-sm p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4">
        <h1 className="text-lg font-bold flex items-center gap-2"><Lock className="w-5 h-5 text-amber-400" /> {title}</h1>
        {children}
      </form>
    </main>
  );
}

export function AskPasscode({ settings, onRight, onBack }: { settings: Pick<Storage, 'getItem'>; onRight: () => void; onBack: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(() => passcodeWait());
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(passcodeWait()), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || passcodeWait()) return setWait(passcodeWait());
    setBusy(true);
    const right = await verifyPin(pin, loadLock(settings)).catch(() => false);
    const left = notePasscode(right);
    if (right) return onRight();
    setBusy(false); setPin(''); setWait(passcodeWait());
    setError(left ? `That passcode isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : '');
  };
  return (
    <Card title="Enter your passcode" onSubmit={check}>
      <p className="text-sm text-slate-300">This data was made without an account, so its passcode is how Biscuit CRM knows it’s yours.</p>
      <input autoFocus type="password" inputMode="numeric" autoComplete="off" aria-label="Passcode" value={pin} onChange={(e) => setPin(digits(e.target.value))} className={`${input} text-center tracking-[0.4em]`} />
      {wait > 0 ? <p role="alert" className="text-xs text-rose-400">Too many wrong passcodes. Try again in {Math.ceil(wait / 60_000)} {wait > 60_000 ? 'minutes' : 'minute'}.</p> : error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <button disabled={busy || wait > 0 || pin.length < 4} className={`${main} w-full`}>Open</button>
      <p className="text-[11px] text-slate-500">Forgotten it? It can’t be reset. Go back, sign in with a different name to start separately, and restore your latest backup.</p>
      <button type="button" onClick={onBack} className={quiet}>Go back</button>
    </Card>
  );
}

export function SetPasscode({ onDone }: { onDone: (set: boolean) => void }) {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = pinProblem(pin) || (pin !== again ? 'The two passcodes don’t match.' : null);
    if (problem) return setError(problem);
    saveLock({ ...loadLock(), action: 'lock', ...(await hashPin(pin)) });
    onDone(true);
  };
  return (
    <Card title="Protect your data with a passcode" onSubmit={save}>
      <p className="text-sm text-slate-300">You sign in with just your name. Without a passcode, anyone using this browser can type the same name and open your data.</p>
      <label className="block text-xs text-slate-400">Passcode (4 to 12 digits)<input autoFocus type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(digits(e.target.value))} className={`${input} mt-1`} /></label>
      <label className="block text-xs text-slate-400">Passcode again<input type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={(e) => setAgain(digits(e.target.value))} className={`${input} mt-1`} /></label>
      {error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <p className="text-[11px] text-slate-500">It can’t be reset if you forget it, so keep a backup. It doesn’t encrypt your data: someone with this computer and the know-how could still read it.</p>
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => onDone(false)} className={quiet}>Not now</button>
        <button className={main}>Set passcode</button>
      </div>
    </Card>
  );
}
