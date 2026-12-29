'use client';

// Biscuit doesn't keep the password for a business's own server, so after the
// page closes someone who uses one for backups or team sync, but signs in
// another way, is asked for it again. Until then both wait.

import React, { useEffect, useState } from 'react';
import { Server } from 'lucide-react';
import { proveServerLogin, savedServer, SERVER_READY_EVENT, serverNeedsPassword, holdServerPassword } from '../packages/storage/src/sync/webdavStore';
import { runTeamSyncNow } from '../packages/storage/src/sync/teamSync';

export default function ServerPasswordPrompt() {
  const [show, setShow] = useState(() => serverNeedsPassword());
  const [later, setLater] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const check = () => setShow(serverNeedsPassword());
    window.addEventListener(SERVER_READY_EVENT, check);
    return () => window.removeEventListener(SERVER_READY_EVENT, check);
  }, []);
  const server = savedServer();
  if (!show || !server) return null;
  if (later) {
    return <button onClick={() => setLater(false)} className="fixed bottom-4 left-4 z-50 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 border border-amber-500/50 text-xs text-amber-200 shadow-xl"><Server className="w-3.5 h-3.5" /> Your server is paused: enter password</button>;
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const c = { ...server, password };
      await proveServerLogin(c);
      holdServerPassword(c);
      setPassword('');
      window.dispatchEvent(new Event(SERVER_READY_EVENT));
      runTeamSyncNow();
    } catch (err) { setError(err instanceof Error ? err.message : 'That didn’t work. Try again.'); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} aria-label="Server password" className="fixed bottom-4 left-4 z-50 w-[min(22rem,calc(100vw-2rem))] p-4 rounded-xl bg-slate-900 border border-amber-500/50 shadow-2xl space-y-2 text-xs text-slate-300">
      <p className="font-bold text-slate-100 flex items-center gap-1.5"><Server className="w-4 h-4 text-amber-400" /> Enter your server password</p>
      <p>Backups and team sync through {new URL(server.url).host} are waiting. Biscuit CRM doesn’t keep the password when the page closes.</p>
      <input type="text" autoComplete="username" value={server.username} readOnly aria-label="Username" className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-400" />
      <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="App password" aria-label="App password" className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100" />
      {error && <p role="alert" className="text-rose-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setLater(true)} className="px-3 py-1.5 text-slate-400 hover:text-white">Later</button>
        <button disabled={busy} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold">{busy ? 'Checking…' : 'Carry on'}</button>
      </div>
    </form>
  );
}
